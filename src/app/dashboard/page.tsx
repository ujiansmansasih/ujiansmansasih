'use client';
// src/app/dashboard/page.tsx - Ringkasan Eksekutif & Operasional Ujian

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { SessionUser } from '@/types';
import { parseGuruScopes } from '@/lib/guru-scope';
import {
  countRegisteredRombelClasses,
  filterRegularRombelClasses,
  formatClassCsvDisplay,
  formatClassTokenDisplay,
  isJenjangClass,
  isRegularRombelClass,
  parseClassCsv,
} from '@/lib/class-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import ExamScheduleCountdown from '@/app/exam-schedule-countdown';
import {
  createAuthHeaders,
  isAdminOrKepsekRole,
  isAdminOrSuperRole,
  isGuruRole,
  isKepalaSekolahRole,
} from '@/lib/role-access';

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
  scheduledExams: number;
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

interface KpiCardItem {
  label: string;
  value: number;
  subLabel: string;
  icon: string;
  accentClass: string;
  href?: string;
  actionHint?: string;
}

const DONUT_RADIUS = 52;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
const MAX_BADGE_PREVIEW = 12;
const POLL_INTERVAL_MS = 180_000;
const KKM_THRESHOLD = 75;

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

function formatWibDateLong(timestampMs: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(timestampMs));
}

function formatWibTimeShort(timestampMs: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestampMs));
}

function formatExamScheduleRange(startRaw: string, endRaw: string): string {
  const start = parseDateSafe(startRaw);
  const end = parseDateSafe(endRaw);
  if (!start) return 'Jadwal belum diatur';

  const dateFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
  });
  const timeFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const startDate = dateFmt.format(start);
  const startTime = timeFmt.format(start);
  if (!end) return `${startDate}, ${startTime} WIB`;

  const endDate = dateFmt.format(end);
  const endTime = timeFmt.format(end);
  if (startDate === endDate) {
    return `${startDate}, ${startTime}–${endTime} WIB`;
  }
  return `${startDate} ${startTime} – ${endDate} ${endTime}`;
}

function getExamPhase(exam: ExamSummary, nowMs: number): 'active' | 'scheduled' | 'completed' {
  const st = String(exam.status || '').trim().toLowerCase();
  const start = parseDateSafe(exam.start_date);
  const end = parseDateSafe(exam.end_date);

  if (st === 'aktif') return 'active';
  if (st === 'completed') return 'completed';
  if (start && start.getTime() > nowMs) return 'scheduled';
  if (end && end.getTime() < nowMs) return 'completed';
  return 'scheduled';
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

function buildSubjectExecutionSummary(
  exams: ExamSummary[],
  allSubjects: string[],
  nowMs: number | null
): SubjectExecutionSummary {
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
    const startedAlready = Boolean(nowMs !== null && start && start.getTime() <= nowMs);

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
    scheduledExams: 0,
    completedExams: 0,
    totalUsers: 0,
    activeUsers: 0,
    totalSubjects: 0,
    totalClasses: 0,
    scheduledClasses: 0,
    totalParticipants: 0,
  });
  const [supervisiSummary, setSupervisiSummary] = useState<{ totalTeachers: number; supervisedCount: number } | null>(null);
  const [examList, setExamList] = useState<ExamSummary[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<string[]>([]);
  const [subjectScoreStats, setSubjectScoreStats] = useState<SubjectScoreStat[]>([]);
  const [selectedMapelKey, setSelectedMapelKey] = useState<string | null>(null);
  const [guruScoreClassFilter, setGuruScoreClassFilter] = useState<string>('');
  const [scoreViewMode, setScoreViewMode] = useState<'chart' | 'table'>('chart');
  const [progressTab, setProgressTab] = useState<'auto' | 'executed' | 'pending'>('auto');
  const [showAllProgressItems, setShowAllProgressItems] = useState(false);
  const [referenceTimeMs, setReferenceTimeMs] = useState<number | null>(null);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);

  const sessionRef = useRef<SessionUser | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const lastSuccessRef = useRef<number>(0);

  // Preserve last good slices across transient errors (Bug #5 fix)
  const latestExamsRef = useRef<ExamSummary[]>([]);
  const latestMasterMapelRef = useRef<string[]>([]);
  const latestMasterKelasRef = useRef<string[]>([]);
  const latestUserSummaryRef = useRef<{ totalUsers: number; activeUsers: number }>({
    totalUsers: 0,
    activeUsers: 0,
  });
  const latestGuruOverviewRef = useRef<{ totalClasses: number; totalParticipants: number }>({
    totalClasses: 0,
    totalParticipants: 0,
  });

  const loadDashboardData = useCallback(async (opts?: { manual?: boolean }) => {
    const s = sessionRef.current;
    if (!s || inFlightRef.current) return;

    inFlightRef.current = true;
    if (opts?.manual && mountedRef.current) {
      setIsRefreshing(true);
    }

    try {
      const isGuru = isGuruRole(s.role);
      const isKepsek = isKepalaSekolahRole(s.role);
      const isAdminOrKepsek = isAdminOrKepsekRole(s.role);
      const guruAssignedSubjects = isGuru ? extractGuruAssignedSubjects(s.kelas || '') : [];
      const encodedUser = encodeURIComponent(s.userID);
      const encodedToken = encodeURIComponent(s.token);
      const authHeaders = createAuthHeaders(s);

      const [examsRes, configRes, scoreStatsRes, userSummaryRes, guruOverviewRes, supervisiRes] =
        await Promise.allSettled([
          fetch('/api/exams', { cache: 'no-store', headers: authHeaders }),
          isGuru ? Promise.resolve(null) : fetchAppConfigClient({ force: Boolean(opts?.manual) }),
          fetch('/api/dashboard/subject-score-stats', {
            cache: 'no-store',
            headers: authHeaders,
          }),
          isAdminOrKepsek
            ? fetch('/api/dashboard/user-summary', {
                cache: 'no-store',
                headers: authHeaders,
              })
            : Promise.resolve(null),
          isGuru
            ? fetch(`/api/dashboard/guru-overview-stats?userID=${encodedUser}&token=${encodedToken}`, {
                cache: 'no-store',
              })
            : Promise.resolve(null),
          isKepsek
            ? fetch('/api/supervisi-ujian', {
                cache: 'no-store',
                headers: authHeaders,
              })
            : Promise.resolve(null),
        ]);

      if (!mountedRef.current) return;

      if (isKepsek && supervisiRes.status === 'fulfilled' && supervisiRes.value && supervisiRes.value.ok) {
        try {
          const supData = (await supervisiRes.value.json()) as {
            success?: boolean;
            teachers?: Array<{ user_id: string }>;
            records?: Array<{ teacher_user_id: string }>;
          };
          if (supData?.success && Array.isArray(supData.teachers)) {
            const assessedSet = new Set(
              (Array.isArray(supData.records) ? supData.records : []).map((r) => String(r.teacher_user_id || '').trim())
            );
            const totalTeachers = supData.teachers.length;
            const supervisedCount = supData.teachers.filter((t) => assessedSet.has(String(t.user_id || '').trim())).length;
            setSupervisiSummary({ totalTeachers, supervisedCount });
          }
        } catch {
          // Abaikan error ringkasan supervisi non-kritis
        }
      }

      let hadAnyError = false;
      let hadAnySuccess = false;

      // 1. Exams
      let examRows = latestExamsRef.current;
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
          latestExamsRef.current = examRows;
          hadAnySuccess = true;
        } catch {
          hadAnyError = true;
        }
      } else {
        hadAnyError = true;
      }

      // 2. App Config (Master Mapel & Kelas)
      let listMapel = latestMasterMapelRef.current;
      let listKelas = latestMasterKelasRef.current;
      if (!isGuru) {
        if (configRes.status === 'fulfilled' && configRes.value) {
          listMapel = normalizeStringList(configRes.value.listMapel);
          listKelas = normalizeStringList(configRes.value.listKelas);
          latestMasterMapelRef.current = listMapel;
          latestMasterKelasRef.current = listKelas;
          hadAnySuccess = true;
        } else {
          hadAnyError = true;
        }
      }

      // 3. Lightweight User Summary (Admin / Kepala Sekolah only — 0 plaintext passwords)
      let totalUsers = latestUserSummaryRef.current.totalUsers;
      let activeUsers = latestUserSummaryRef.current.activeUsers;
      if (isAdminOrKepsek) {
        if (userSummaryRes.status === 'fulfilled' && userSummaryRes.value && userSummaryRes.value.ok) {
          try {
            const payload = (await userSummaryRes.value.json()) as {
              totalUsers?: unknown;
              activeUsers?: unknown;
            };
            const parsedTotal = Number(payload.totalUsers);
            const parsedActive = Number(payload.activeUsers);
            if (Number.isFinite(parsedTotal) && Number.isFinite(parsedActive)) {
              totalUsers = Math.max(0, Math.floor(parsedTotal));
              activeUsers = Math.max(0, Math.floor(parsedActive));
              latestUserSummaryRef.current = { totalUsers, activeUsers };
              hadAnySuccess = true;
            }
          } catch {
            hadAnyError = true;
          }
        } else {
          hadAnyError = true;
        }
      }

      // 4. Guru Overview Stats
      const guruScopes = isGuru ? parseGuruScopes(s.kelas || '') : [];
      const guruConcreteClasses = Array.from(
        new Set(
          guruScopes
            .flatMap((scope) => scope.kelas)
            .flatMap((k) => parseClassCsv(k))
            .filter(Boolean)
        )
      ).filter((k) => !isJenjangClass(k));
      const guruRegularClasses = guruConcreteClasses.filter((k) => isRegularRombelClass(k));
      const guruAssignedClasses =
        guruRegularClasses.length > 0 ? guruRegularClasses : guruConcreteClasses;

      let totalParticipants = latestGuruOverviewRef.current.totalParticipants;
      let overviewClasses = latestGuruOverviewRef.current.totalClasses;
      if (isGuru) {
        if (guruOverviewRes.status === 'fulfilled' && guruOverviewRes.value && guruOverviewRes.value.ok) {
          try {
            const guruOverview = (await guruOverviewRes.value.json()) as {
              totalClasses?: unknown;
              totalParticipants?: unknown;
            };
            const parsedClasses = Number(guruOverview.totalClasses);
            const parsedParticipants = Number(guruOverview.totalParticipants);
            overviewClasses =
              Number.isFinite(parsedClasses) && parsedClasses > 0 ? Math.floor(parsedClasses) : 0;
            totalParticipants = Number.isFinite(parsedParticipants)
              ? Math.max(0, Math.floor(parsedParticipants))
              : 0;
            latestGuruOverviewRef.current = { totalClasses: overviewClasses, totalParticipants };
            hadAnySuccess = true;
          } catch {
            hadAnyError = true;
          }
        } else {
          hadAnyError = true;
        }
      }

      // 5. Subject Score Stats
      let nextSubjectScoreStats: SubjectScoreStat[] | null = null;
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
          hadAnySuccess = true;
        } catch {
          hadAnyError = true;
        }
      } else {
        hadAnyError = true;
      }

      if (!mountedRef.current) return;

      if (isKepsek && supervisiRes.status === 'fulfilled' && supervisiRes.value && supervisiRes.value.ok) {
        try {
          const supData = (await supervisiRes.value.json()) as {
            success?: boolean;
            teachers?: Array<{ user_id: string }>;
            records?: Array<{ teacher_user_id: string }>;
          };
          if (supData?.success && Array.isArray(supData.teachers)) {
            const assessedSet = new Set(
              (Array.isArray(supData.records) ? supData.records : []).map((r) => String(r.teacher_user_id || '').trim())
            );
            const totalTeachers = supData.teachers.length;
            const supervisedCount = supData.teachers.filter((t) => assessedSet.has(String(t.user_id || '').trim())).length;
            setSupervisiSummary({ totalTeachers, supervisedCount });
          }
        } catch {
          // Abaikan error ringkasan supervisi non-kritis
        }
      }

      const nowMs = Date.now();
      const uniqueSubjects = new Set(examRows.map((item) => item.subject.toLowerCase()).filter(Boolean));
      const scheduledRombelClasses = filterRegularRombelClasses(examRows.map((item) => item.kelas));
      const registeredRombelCount = countRegisteredRombelClasses(listKelas);

      let activeExams = 0;
      let scheduledExams = 0;
      let completedExams = 0;
      for (const item of examRows) {
        const phase = getExamPhase(item, nowMs);
        if (phase === 'active') activeExams += 1;
        else if (phase === 'completed') completedExams += 1;
        else scheduledExams += 1;
      }

      const fallbackSubjects = Array.from(
        new Set(examRows.map((item) => normalizeSubjectName(item.subject)).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));

      const visibleSubjects = isGuru
        ? guruAssignedSubjects.length > 0
          ? guruAssignedSubjects
          : fallbackSubjects
        : listMapel.length > 0
          ? listMapel
          : fallbackSubjects;

      const totalSubjects = isGuru
        ? visibleSubjects.length
        : listMapel.length > 0
          ? listMapel.length
          : uniqueSubjects.size;

      const baseTotalClasses =
        isGuru && guruAssignedClasses.length > 0
          ? guruAssignedClasses.length
          : listKelas.length > 0
            ? registeredRombelCount
            : scheduledRombelClasses.length;
      const totalClasses = isGuru ? Math.max(baseTotalClasses, overviewClasses) : baseTotalClasses;

      setExamList(examRows);
      setMasterSubjects(visibleSubjects);
      if (nextSubjectScoreStats !== null) {
        setSubjectScoreStats(nextSubjectScoreStats);
      }
      setStats({
        totalExams: examRows.length,
        activeExams,
        scheduledExams,
        completedExams,
        totalUsers,
        activeUsers,
        totalSubjects,
        totalClasses,
        scheduledClasses: scheduledRombelClasses.length,
        totalParticipants,
      });
      setReferenceTimeMs(nowMs);

      if (hadAnySuccess) {
        lastSuccessRef.current = nowMs;
        setLastUpdatedMs(nowMs);
      }

      if (hadAnyError) {
        setSyncWarning(
          hadAnySuccess
            ? 'Sebagian data gagal diperbarui. Menampilkan data terakhir yang tersedia.'
            : 'Koneksi ke server sedang terkendala. Menampilkan data terakhir.'
        );
      } else {
        setSyncWarning(null);
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let parsedSession: SessionUser | null = null;
    try {
      const raw = sessionStorage.getItem('ujianSession');
      if (raw) {
        parsedSession = JSON.parse(raw) as SessionUser;
      }
    } catch {
      parsedSession = null;
    }

    sessionRef.current = parsedSession;

    // Jalankan pemuatan awal secara asinkron agar sinkronisasi state bersih terhadap React Compiler
    const initTimer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      if (!parsedSession) {
        setLoading(false);
        return;
      }
      setSession(parsedSession);
      void loadDashboardData();
    }, 0);

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      void loadDashboardData();
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastSuccessRef.current >= POLL_INTERVAL_MS) {
        void loadDashboardData();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(initTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadDashboardData]);

  const role = session?.role;
  const isAdmin = isAdminOrSuperRole(role);
  const isKepalaSekolah = isKepalaSekolahRole(role);
  const isAdminLike = isAdmin || isKepalaSekolah;

  const subjectExecution = useMemo(
    () => buildSubjectExecutionSummary(examList, masterSubjects, referenceTimeMs),
    [examList, masterSubjects, referenceTimeMs]
  );

  // Bug #2 fix: Jangan buang status 'Non-Aktif' karena /api/exams menandai ujian masa depan sebagai 'Non-Aktif'
  const upcomingSchedule = useMemo(() => {
    if (referenceTimeMs === null) {
      return { nextStartIso: null, nextSubject: null };
    }
    let earliestMs = Number.POSITIVE_INFINITY;
    let nextStartIso: string | null = null;
    let nextSubject: string | null = null;

    for (const exam of examList) {
      const st = String(exam.status || '').trim().toLowerCase();
      if (st === 'completed') continue;
      const start = parseDateSafe(exam.start_date);
      if (!start) continue;
      const ms = start.getTime();
      if (ms > referenceTimeMs && ms < earliestMs) {
        earliestMs = ms;
        nextStartIso = start.toISOString();
        nextSubject = exam.subject || null;
      }
    }

    return { nextStartIso, nextSubject };
  }, [examList, referenceTimeMs]);

  const executedCount = subjectExecution.executedSubjects.length;
  const pendingCount = subjectExecution.pendingSubjects.length;
  const totalSubjectProgress = executedCount + pendingCount;
  const executedPercent =
    totalSubjectProgress > 0 ? Math.round((executedCount / totalSubjectProgress) * 100) : 0;

  const executedArcLength =
    totalSubjectProgress > 0 ? (executedCount / totalSubjectProgress) * DONUT_CIRCUMFERENCE : 0;
  const pendingArcLength = Math.max(0, DONUT_CIRCUMFERENCE - executedArcLength);

  const effectiveProgressTab: 'executed' | 'pending' =
    progressTab === 'auto' ? (executedCount > 0 ? 'executed' : 'pending') : progressTab;

  const activeProgressList =
    effectiveProgressTab === 'executed'
      ? subjectExecution.executedSubjects
      : subjectExecution.pendingSubjects;
  const visibleProgressItems = showAllProgressItems
    ? activeProgressList
    : activeProgressList.slice(0, MAX_BADGE_PREVIEW);

  const availableScoreClasses = useMemo(() => {
    return Array.from(
      new Set(subjectScoreStats.map((s) => s.kelas).filter(Boolean)) as Set<string>
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }));
  }, [subjectScoreStats]);

  const displayedScoreStats = useMemo(() => {
    if (!guruScoreClassFilter) return subjectScoreStats;
    return subjectScoreStats.filter((s) => s.kelas === guruScoreClassFilter);
  }, [subjectScoreStats, guruScoreClassFilter]);

  // Bug #4 fix: Derivasi live dari selectedMapelKey agar tidak stale setelah polling
  const selectedMapelGraph = useMemo(() => {
    if (!selectedMapelKey) return null;
    return (
      displayedScoreStats.find((s) => s.subject === selectedMapelKey) ||
      subjectScoreStats.find((s) => s.subject === selectedMapelKey) ||
      null
    );
  }, [selectedMapelKey, displayedScoreStats, subjectScoreStats]);

  const selectedMapelIndex = selectedMapelGraph
    ? displayedScoreStats.findIndex((s) => s.subject === selectedMapelGraph.subject)
    : -1;

  // Keyboard accessibility untuk Modal Detail Grafik (Escape, ArrowLeft, ArrowRight)
  useEffect(() => {
    if (!selectedMapelKey) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedMapelKey(null);
      } else if (event.key === 'ArrowLeft' && selectedMapelIndex > 0) {
        setSelectedMapelKey(displayedScoreStats[selectedMapelIndex - 1].subject);
      } else if (
        event.key === 'ArrowRight' &&
        selectedMapelIndex >= 0 &&
        selectedMapelIndex < displayedScoreStats.length - 1
      ) {
        setSelectedMapelKey(displayedScoreStats[selectedMapelIndex + 1].subject);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedMapelKey, selectedMapelIndex, displayedScoreStats]);

  // Bug #3 fix: Pencocokan mapel dari chip "Sudah Dilaksanakan" untuk Guru (rawSubject) & Admin (subject)
  const findMatchingScoreStat = useCallback(
    (subjectLabel: string): SubjectScoreStat | undefined => {
      const target = subjectLabel.trim().toLowerCase();
      const matcher = (s: SubjectScoreStat) =>
        s.subject.trim().toLowerCase() === target ||
        String(s.rawSubject || '').trim().toLowerCase() === target;
      return displayedScoreStats.find(matcher) || subjectScoreStats.find(matcher);
    },
    [displayedScoreStats, subjectScoreStats]
  );

  // Agenda & Status Ujian Terkini (0 query tambahan — memanfaatkan examList)
  const prioritizedExams = useMemo(() => {
    if (referenceTimeMs === null || examList.length === 0) return [];
    const rank = { active: 0, scheduled: 1, completed: 2 } as const;
    return [...examList]
      .map((exam) => ({
        exam,
        phase: getExamPhase(exam, referenceTimeMs),
        startMs: parseDateSafe(exam.start_date)?.getTime() ?? Number.MAX_SAFE_INTEGER,
        endMs: parseDateSafe(exam.end_date)?.getTime() ?? 0,
      }))
      .sort((a, b) => {
        if (rank[a.phase] !== rank[b.phase]) return rank[a.phase] - rank[b.phase];
        if (a.phase === 'active') return a.endMs - b.endMs;
        if (a.phase === 'scheduled') return a.startMs - b.startMs;
        return b.endMs - a.endMs;
      })
      .slice(0, 5);
  }, [examList, referenceTimeMs]);

  const hasScoreData = !loading && displayedScoreStats.length > 0;
  const scoreChartWidth = Math.max(580, 92 + displayedScoreStats.length * 102);
  const scoreChartHeight = 224;
  const scoreChartPad = { top: 14, right: 16, bottom: 32, left: 34 };
  const scorePlotHeight = scoreChartHeight - scoreChartPad.top - scoreChartPad.bottom;
  const scorePlotWidth = scoreChartWidth - scoreChartPad.left - scoreChartPad.right;
  const scoreGroupStep = displayedScoreStats.length > 0 ? scorePlotWidth / displayedScoreStats.length : 0;
  const scoreBarWidth = Math.max(10, Math.min(18, scoreGroupStep * 0.18));
  const scoreBarGap = Math.max(3, Math.min(8, scoreBarWidth * 0.35));
  const scoreGroupWidth = scoreBarWidth * 3 + scoreBarGap * 2;
  const scoreTicks = [0, 20, 40, 60, 80, 100];
  const kkmLineY = scoreChartPad.top + ((100 - KKM_THRESHOLD) / 100) * scorePlotHeight;

  const summaryCards: KpiCardItem[] = isAdminLike
    ? [
        {
          label: 'Total Pengguna',
          value: stats.totalUsers,
          subLabel:
            stats.totalUsers > 0 ? `${stats.activeUsers} akun aktif` : 'Belum ada akun terdaftar',
          icon: 'fa-users',
          accentClass: 'text-brand bg-blue-50 border-blue-100',
          ...(isAdmin ? { href: '/dashboard/users', actionHint: 'Kelola' } : {}),
        },
        {
          label: 'Mata Pelajaran',
          value: stats.totalSubjects,
          subLabel:
            totalSubjectProgress > 0
              ? `${executedCount} sudah • ${pendingCount} belum`
              : 'Belum ada data mapel',
          icon: 'fa-book-open',
          accentClass: 'text-emerald-700 bg-emerald-50 border-emerald-100',
          href: '/dashboard/bank-soal',
          actionHint: 'Bank Soal',
        },
        {
          label: 'Kelas Terdaftar',
          value: stats.totalClasses,
          subLabel:
            stats.scheduledClasses > 0
              ? `${stats.scheduledClasses} kelas terjadwal`
              : 'Master rombongan belajar',
          icon: 'fa-school',
          accentClass: 'text-amber-700 bg-amber-50 border-amber-100',
          href: isAdmin ? '/dashboard/exams' : '/dashboard/results',
          actionHint: isAdmin ? 'Jadwal' : 'Rekap',
        },
        {
          label: 'Jadwal Ujian',
          value: stats.totalExams,
          subLabel:
            stats.totalExams > 0
              ? `${stats.activeExams} aktif • ${stats.completedExams} selesai`
              : 'Belum ada jadwal ujian',
          icon: 'fa-clipboard-check',
          accentClass: 'text-slate-700 bg-slate-100 border-slate-200/80',
          href: stats.activeExams > 0 || isKepalaSekolah ? '/dashboard/monitor' : '/dashboard/exams',
          actionHint: stats.activeExams > 0 || isKepalaSekolah ? 'Monitor' : 'Kelola',
        },
      ]
    : [
        {
          label: 'Mata Pelajaran',
          value: stats.totalSubjects,
          subLabel:
            totalSubjectProgress > 0
              ? `${executedCount} sudah • ${pendingCount} belum`
              : 'Mapel penugasan aktif',
          icon: 'fa-book-open',
          accentClass: 'text-emerald-700 bg-emerald-50 border-emerald-100',
          href: '/dashboard/bank-soal',
          actionHint: 'Bank Soal',
        },
        {
          label: 'Kelas Diampu',
          value: stats.totalClasses,
          subLabel:
            stats.scheduledClasses > 0
              ? `${stats.scheduledClasses} kelas terjadwal`
              : 'Kelas penugasan aktif',
          icon: 'fa-school',
          accentClass: 'text-amber-700 bg-amber-50 border-amber-100',
          href: '/dashboard/kisi-kisi',
          actionHint: 'Administrasi',
        },
        {
          label: 'Peserta Ujian',
          value: stats.totalParticipants,
          subLabel: 'Total peserta didik terdaftar',
          icon: 'fa-user-graduate',
          accentClass: 'text-brand bg-blue-50 border-blue-100',
          href: '/dashboard/hasil',
          actionHint: 'Koreksi & Jawaban',
        },
        {
          label: 'Jadwal Ujian',
          value: stats.totalExams,
          subLabel:
            stats.totalExams > 0
              ? `${stats.activeExams} aktif • ${stats.completedExams} selesai`
              : 'Belum ada jadwal ujian',
          icon: 'fa-clipboard-check',
          accentClass: 'text-slate-700 bg-slate-100 border-slate-200/80',
          href: '/dashboard/results',
          actionHint: 'Rekap Nilai',
        },
      ];

  const pageTitle = isAdmin
    ? 'Ringkasan Eksekutif Ujian'
    : isKepalaSekolah
      ? 'Ringkasan Pengawasan Ujian'
      : 'Ringkasan Ujian Pengampu';

  const emptyStateCta = isAdmin
    ? { href: '/dashboard/exams', label: 'Kelola Jadwal Ujian', icon: 'fa-calendar-plus' }
    : isKepalaSekolah
      ? { href: '/dashboard/monitor', label: 'Buka Monitor Ujian', icon: 'fa-satellite-dish' }
      : { href: '/dashboard/results', label: 'Lihat Rekap Nilai', icon: 'fa-chart-bar' };

  const agendaAllHref = isAdmin
    ? '/dashboard/exams'
    : isKepalaSekolah
      ? '/dashboard/monitor'
      : '/dashboard/results';

  const agendaAllLabel = isAdmin
    ? 'Kelola Semua Jadwal'
    : isKepalaSekolah
      ? 'Buka Monitor Ujian'
      : 'Lihat Rekap Nilai';

  return (
    <div className="space-y-3 fade-in pb-2">
      {/* Formal Executive Header Bar */}
      <section className="bg-white border border-slate-200/90 border-l-4 border-l-brand rounded-xl px-4 py-3 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold text-slate-900 font-heading leading-snug tracking-tight truncate">
              {pageTitle}
            </h1>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
              <span className="font-semibold text-slate-700">{session?.username || 'Pengguna'}</span>
              <span className="text-slate-300" aria-hidden="true">•</span>
              <span>{role || 'Panel Ujian'}</span>
              {referenceTimeMs !== null && (
                <>
                  <span className="text-slate-300" aria-hidden="true">•</span>
                  <span>{formatWibDateLong(referenceTimeMs)}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center flex-wrap gap-2 flex-shrink-0">
            {!loading && (
              <ExamScheduleCountdown
                nextStartIso={upcomingSchedule.nextStartIso}
                nextSubject={upcomingSchedule.nextSubject}
                activeCount={stats.activeExams}
                variant="dashboard-light"
              />
            )}

            <div
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold border ${
                loading
                  ? 'bg-slate-50 border-slate-200 text-slate-400'
                  : stats.activeExams > 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
            >
              {loading ? (
                <span className="h-3.5 w-20 rounded bg-slate-200 animate-pulse" />
              ) : (
                <>
                  <span
                    className={`w-2 h-2 rounded-full ${
                      stats.activeExams > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                    }`}
                  />
                  <span className="tabular-nums whitespace-nowrap">
                    {stats.activeExams} Ujian Berlangsung
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 pl-1.5 border-l border-slate-200">
              {lastUpdatedMs !== null && (
                <span
                  className="hidden sm:inline text-[11px] text-slate-400 tabular-nums whitespace-nowrap"
                  title="Waktu pembaruan data terakhir (WIB)"
                >
                  {formatWibTimeShort(lastUpdatedMs)} WIB
                </span>
              )}
              <button
                type="button"
                onClick={() => void loadDashboardData({ manual: true })}
                disabled={isRefreshing || loading}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                title="Perbarui data ringkasan sekarang"
              >
                <i
                  className={`fas fa-sync-alt text-[10px] text-slate-500 ${
                    isRefreshing ? 'fa-spin text-brand' : ''
                  }`}
                />
                <span>Perbarui</span>
              </button>
            </div>
          </div>
        </div>

        {syncWarning && (
          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
            <span className="flex items-center gap-1.5 min-w-0">
              <i className="fas fa-exclamation-triangle text-amber-600 flex-shrink-0" />
              <span className="truncate">{syncWarning}</span>
            </span>
            <button
              type="button"
              onClick={() => void loadDashboardData({ manual: true })}
              className="font-semibold text-amber-900 hover:underline whitespace-nowrap cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        )}
      </section>

      {/* 4 Formal Role-Aware KPI Cards */}
      <section aria-label="Ringkasan indikator utama" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 items-stretch">
        {loading
          ? Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={`kpi-skeleton-${idx}`}
                className="bg-white rounded-xl border border-slate-200/90 shadow-sm h-full p-3 flex flex-col justify-between gap-2 animate-pulse"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="h-3 w-20 rounded bg-slate-200" />
                    <div className="h-6 w-12 rounded bg-slate-200" />
                  </div>
                  <div className="w-9 h-9 rounded-lg bg-slate-100 shrink-0" />
                </div>
                <div className="pt-2 border-t border-slate-100">
                  <div className="h-2.5 w-28 rounded bg-slate-100" />
                </div>
              </div>
            ))
          : summaryCards.map((card) => {
              const cardContent = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 text-left">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                        {card.label}
                      </div>
                      <div className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 font-heading leading-tight mt-1 tabular-nums">
                        {card.value.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${card.accentClass}`}
                    >
                      <i className={`fas ${card.icon} text-sm`} />
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-slate-500 truncate">{card.subLabel}</span>
                    {card.href && card.actionHint && (
                      <span className="text-brand font-semibold inline-flex items-center gap-1 whitespace-nowrap flex-shrink-0 group-hover:underline">
                        {card.actionHint}
                        <i className="fas fa-arrow-right text-[9px]" />
                      </span>
                    )}
                  </div>
                </>
              );

              if (card.href) {
                return (
                  <Link
                    key={card.label}
                    href={card.href}
                    prefetch={false}
                    className="group bg-white rounded-xl border border-slate-200/90 hover:border-brand/40 shadow-sm hover:shadow transition-all h-full p-3 flex flex-col justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-brand/25"
                  >
                    {cardContent}
                  </Link>
                );
              }

              return (
                <div
                  key={card.label}
                  className="bg-white rounded-xl border border-slate-200/90 shadow-sm h-full p-3 flex flex-col justify-between gap-2"
                >
                  {cardContent}
                </div>
              );
            })}
      </section>

      {isKepalaSekolah && (
        <section
          aria-label="Pintasan Pengawasan Kepala Sekolah"
          className="bg-white rounded-xl border border-slate-200/90 shadow-sm px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center flex-shrink-0">
              <i className="fas fa-user-tie text-xs" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800 truncate">Panel Pengawasan Kepala Sekolah</p>
              <p className="text-[11px] text-slate-500 truncate">
                {supervisiSummary
                  ? `Progres Supervisi Guru: ${supervisiSummary.supervisedCount} dari ${supervisiSummary.totalTeachers} guru telah dinilai`
                  : 'Pantau kesiapan soal, supervisi guru, dan analisis mutu hasil ujian.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
            <Link
              href="/dashboard/bank-soal/progres-pengumpulan-soal"
              prefetch={false}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors"
            >
              <i className="fas fa-chart-line text-blue-600 text-[11px]" /> Progres Soal
            </Link>
            <Link
              href="/dashboard/supervisi-ujian"
              prefetch={false}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold transition-colors"
            >
              <i className="fas fa-eye text-[11px]" /> Supervisi Soal
            </Link>
            <Link
              href="/dashboard/analisis-ujian"
              prefetch={false}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold transition-colors"
            >
              <i className="fas fa-chart-pie text-[11px]" /> Analisis Ujian
            </Link>
            <Link
              href="/dashboard/pesan-ujian"
              prefetch={false}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 text-xs font-semibold transition-colors"
            >
              <i className="fas fa-bullhorn text-[11px]" /> Pesan Ujian
            </Link>
          </div>
        </section>
      )}

      {/* Main Analytics Grid (12 Columns: 5 + 7) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        {/* Left Card: Progres Pelaksanaan Mapel (5 Columns) */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm lg:col-span-5 h-full flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <i className="fas fa-chart-pie text-brand text-xs flex-shrink-0" />
              <h2 className="font-bold text-slate-800 text-xs sm:text-sm font-heading truncate">
                Progres Pelaksanaan Mapel
              </h2>
            </div>
            {loading ? (
              <span className="h-4 w-16 rounded bg-slate-200 animate-pulse" />
            ) : (
              <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200/80 px-2 py-0.5 rounded-md tabular-nums whitespace-nowrap">
                {executedCount}/{totalSubjectProgress} Mapel
              </span>
            )}
          </div>

          <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
            {loading ? (
              <div className="flex-1 flex flex-col justify-between gap-3 min-h-[245px] animate-pulse">
                <div className="flex items-center justify-around gap-3 py-1">
                  <div className="w-24 h-24 rounded-full border-[12px] border-slate-200 flex-shrink-0" />
                  <div className="flex-1 max-w-[190px] space-y-2">
                    <div className="h-11 rounded-lg bg-slate-100" />
                    <div className="h-11 rounded-lg bg-slate-100" />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="h-8 rounded-lg bg-slate-100" />
                  <div className="h-24 rounded-lg bg-slate-100" />
                </div>
              </div>
            ) : totalSubjectProgress === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-6 min-h-[245px]">
                <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 text-slate-400 flex items-center justify-center mb-2.5">
                  <i className="fas fa-book-open text-base" />
                </div>
                <h3 className="text-sm font-bold text-slate-700 font-heading">
                  Belum Ada Data Mata Pelajaran
                </h3>
                <p className="text-xs text-slate-500 max-w-xs mt-1 leading-relaxed">
                  Tambahkan daftar mata pelajaran atau jadwal ujian untuk memantau progres pelaksanaan.
                </p>
              </div>
            ) : (
              <>
                {/* Crisp Donut Chart (Bug #6 fixed: conditional circles, no 0% stray dot) */}
                <div className="flex items-center justify-between sm:justify-around gap-3 py-0.5">
                  <div className="relative w-24 h-24 flex-shrink-0">
                    <svg viewBox="0 0 140 140" className="w-full h-full" aria-hidden="true">
                      <g transform="rotate(-90 70 70)">
                        <circle
                          cx="70"
                          cy="70"
                          r={DONUT_RADIUS}
                          fill="none"
                          stroke="#e2e8f0"
                          strokeWidth="14"
                        />
                        {executedCount > 0 && (
                          <circle
                            cx="70"
                            cy="70"
                            r={DONUT_RADIUS}
                            fill="none"
                            stroke="#059669"
                            strokeWidth="14"
                            strokeLinecap="butt"
                            strokeDasharray={`${executedArcLength} ${DONUT_CIRCUMFERENCE}`}
                            strokeDashoffset={0}
                          />
                        )}
                        {pendingCount > 0 && (
                          <circle
                            cx="70"
                            cy="70"
                            r={DONUT_RADIUS}
                            fill="none"
                            stroke="#d97706"
                            strokeWidth="14"
                            strokeLinecap="butt"
                            strokeDasharray={`${pendingArcLength} ${DONUT_CIRCUMFERENCE}`}
                            strokeDashoffset={-executedArcLength}
                          />
                        )}
                      </g>
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-lg font-bold text-slate-900 font-heading tabular-nums leading-none">
                        {executedPercent}%
                      </span>
                      <span className="text-[10px] font-medium text-slate-500 mt-0.5">Terlaksana</span>
                    </div>
                  </div>

                  <div className="space-y-2 flex-1 max-w-[205px]">
                    <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-emerald-800 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-600" />
                          Sudah Dilaksanakan
                        </span>
                        <span className="font-bold text-emerald-900 tabular-nums">{executedCount}</span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-full bg-emerald-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                          style={{ width: `${executedPercent}%` }}
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-amber-800 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                          Belum Dilaksanakan
                        </span>
                        <span className="font-bold text-amber-900 tabular-nums">{pendingCount}</span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-full bg-amber-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500 transition-all duration-300"
                          style={{ width: `${100 - executedPercent}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Compact Tabbed Subject Directory */}
                <div className="flex-1 flex flex-col border border-slate-200/80 rounded-lg bg-slate-50/50 overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-200/80 bg-white px-2 py-1.5 gap-2">
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => {
                          setProgressTab('executed');
                          setShowAllProgressItems(false);
                        }}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                          effectiveProgressTab === 'executed'
                            ? 'bg-white text-emerald-800 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Sudah ({executedCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProgressTab('pending');
                          setShowAllProgressItems(false);
                        }}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                          effectiveProgressTab === 'pending'
                            ? 'bg-white text-amber-800 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Belum ({pendingCount})
                      </button>
                    </div>

                    {activeProgressList.length > MAX_BADGE_PREVIEW && (
                      <button
                        type="button"
                        onClick={() => setShowAllProgressItems((prev) => !prev)}
                        className="text-[11px] font-semibold text-brand hover:text-brand-dark hover:underline whitespace-nowrap cursor-pointer"
                      >
                        {showAllProgressItems
                          ? 'Ringkas'
                          : `+${activeProgressList.length - MAX_BADGE_PREVIEW} lainnya`}
                      </button>
                    )}
                  </div>

                  <div className="p-2.5 flex-1">
                    {activeProgressList.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-4">
                        {effectiveProgressTab === 'executed'
                          ? 'Belum ada mata pelajaran yang dimulai.'
                          : 'Seluruh mata pelajaran telah dilaksanakan.'}
                      </p>
                    ) : effectiveProgressTab === 'executed' ? (
                      <div className="flex flex-wrap gap-1.5">
                        {visibleProgressItems.map((item) => {
                          const foundStat = findMatchingScoreStat(item);
                          if (foundStat) {
                            return (
                              <button
                                key={`done-${item}`}
                                type="button"
                                onClick={() => {
                                  if (
                                    guruScoreClassFilter &&
                                    foundStat.kelas &&
                                    foundStat.kelas !== guruScoreClassFilter
                                  ) {
                                    setGuruScoreClassFilter(foundStat.kelas);
                                  }
                                  setSelectedMapelKey(foundStat.subject);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] leading-tight bg-white border border-emerald-200 hover:border-brand text-slate-700 hover:text-brand font-medium px-2.5 py-1 rounded-md shadow-sm transition-colors cursor-pointer"
                                title={`Lihat rincian nilai ${item}`}
                              >
                                <span>{item}</span>
                                <i className="fas fa-chart-simple text-[9px] text-emerald-600" />
                              </button>
                            );
                          }
                          return (
                            <span
                              key={`done-${item}`}
                              className="inline-flex items-center text-[11px] leading-tight bg-white border border-slate-200 text-slate-600 px-2.5 py-1 rounded-md"
                              title="Belum ada nilai tersimpan"
                            >
                              {item}
                            </span>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {visibleProgressItems.map((item) => (
                          <span
                            key={`pending-${item}`}
                            className="inline-flex items-center text-[11px] leading-tight bg-white border border-amber-200/90 text-amber-900 px-2.5 py-1 rounded-md"
                          >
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

        {/* Right Card: Rekapitulasi Capaian Nilai (7 Columns) */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm lg:col-span-7 h-full flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <i className="fas fa-chart-bar text-brand text-xs flex-shrink-0" />
              <h2 className="font-bold text-slate-800 text-xs sm:text-sm font-heading truncate">
                {role === 'Guru' ? 'Capaian Nilai per Mapel & Kelas' : 'Capaian Nilai per Mata Pelajaran'}
              </h2>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {availableScoreClasses.length > 1 && (
                <select
                  aria-label="Filter kelas capaian nilai"
                  value={guruScoreClassFilter}
                  onChange={(e) => setGuruScoreClassFilter(e.target.value)}
                  className="h-7 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand cursor-pointer"
                >
                  <option value="">Semua Kelas ({availableScoreClasses.length})</option>
                  {availableScoreClasses.map((cls) => (
                    <option key={cls} value={cls}>
                      Kelas {cls}
                    </option>
                  ))}
                </select>
              )}

              {hasScoreData && (
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setScoreViewMode('chart')}
                    className={`px-2.5 py-0.5 rounded-md transition-colors cursor-pointer ${
                      scoreViewMode === 'chart'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <i className="fas fa-chart-column text-[10px] mr-1" />
                    Grafik
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreViewMode('table')}
                    className={`px-2.5 py-0.5 rounded-md transition-colors cursor-pointer ${
                      scoreViewMode === 'table'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <i className="fas fa-table text-[10px] mr-1" />
                    Tabel
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
            {loading ? (
              <div className="flex-1 flex flex-col justify-between gap-2.5 min-h-[245px] animate-pulse">
                <div className="flex-1 min-h-[205px] rounded-lg border border-slate-100 bg-slate-50 px-6 pt-6 pb-3 flex items-end justify-around gap-4">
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
                  <div className="h-3 w-52 rounded bg-slate-100" />
                  <div className="h-3 w-24 rounded bg-slate-100" />
                </div>
              </div>
            ) : displayedScoreStats.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-6 min-h-[245px]">
                <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 text-brand flex items-center justify-center mb-3">
                  <i className="fas fa-chart-column text-lg" />
                </div>
                <h3 className="text-sm font-bold text-slate-800 font-heading">
                  {guruScoreClassFilter
                    ? `Belum Ada Nilai untuk Kelas ${guruScoreClassFilter}`
                    : 'Belum Ada Statistik Capaian Nilai'}
                </h3>
                <p className="text-xs text-slate-500 max-w-sm mt-1 leading-relaxed">
                  {guruScoreClassFilter
                    ? 'Belum ada ujian yang diselesaikan peserta pada kelas ini. Pilih kelas lain atau tampilkan semua kelas.'
                    : 'Ringkasan nilai terendah, rata-rata, dan tertinggi per mata pelajaran akan tampil otomatis setelah ujian selesai dikerjakan.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {guruScoreClassFilter && (
                    <button
                      type="button"
                      onClick={() => setGuruScoreClassFilter('')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <i className="fas fa-filter-circle-xmark text-[11px]" />
                      Tampilkan Semua Kelas
                    </button>
                  )}
                  <Link
                    href={emptyStateCta.href}
                    prefetch={false}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-brand hover:bg-brand-dark text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    <i className={`fas ${emptyStateCta.icon} text-[11px]`} />
                    <span>{emptyStateCta.label}</span>
                  </Link>
                </div>
              </div>
            ) : scoreViewMode === 'chart' ? (
              <>
                <div className="flex items-center justify-between flex-wrap gap-2 text-[11px] px-0.5">
                  <div className="flex items-center flex-wrap gap-3">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                      <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                      Terendah
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                      <span className="w-2.5 h-2.5 rounded-sm bg-brand" />
                      Rata-rata
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                      Tertinggi
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-500">
                      <span className="w-4 border-t border-dashed border-amber-500" />
                      Acuan {KKM_THRESHOLD}
                    </span>
                  </div>
                  <span className="text-slate-400 hidden sm:inline">
                    Klik batang untuk rincian
                  </span>
                </div>

                <div className="w-full overflow-x-auto flex-1 flex items-center">
                  <svg
                    viewBox={`0 0 ${scoreChartWidth} ${scoreChartHeight}`}
                    className="w-full min-w-[500px] h-[224px]"
                    role="img"
                    aria-label="Grafik batang capaian nilai terendah, rata-rata, dan tertinggi per mata pelajaran"
                  >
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
                            strokeDasharray={tick === 0 ? undefined : '3 3'}
                          />
                          <text
                            x={scoreChartPad.left - 8}
                            y={y + 3.5}
                            textAnchor="end"
                            fontSize="10"
                            fill="#64748b"
                          >
                            {tick}
                          </text>
                        </g>
                      );
                    })}

                    {/* Garis Acuan KKM 75 */}
                    <line
                      x1={scoreChartPad.left}
                      y1={kkmLineY}
                      x2={scoreChartWidth - scoreChartPad.right}
                      y2={kkmLineY}
                      stroke="#d97706"
                      strokeWidth="1.2"
                      strokeDasharray="5 4"
                      opacity="0.7"
                    />

                    {displayedScoreStats.map((item, idx) => {
                      const centerX = scoreChartPad.left + scoreGroupStep * idx + scoreGroupStep / 2;
                      const groupStartX = centerX - scoreGroupWidth / 2;
                      const bars = [
                        { key: 'low', value: item.lowest, color: '#f43f5e' },
                        { key: 'avg', value: item.average, color: '#297bbf' },
                        { key: 'high', value: item.highest, color: '#059669' },
                      ];
                      return (
                        <g
                          key={`score-${item.subject}`}
                          role="button"
                          tabIndex={0}
                          aria-label={`${item.subject}: Terendah ${formatScore(item.lowest)}, Rata-rata ${formatScore(item.average)}, Tertinggi ${formatScore(item.highest)}`}
                          className="cursor-pointer group focus:outline-none"
                          onClick={() => setSelectedMapelKey(item.subject)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedMapelKey(item.subject);
                            }
                          }}
                        >
                          <title>
                            {item.subject} — Terendah: {formatScore(item.lowest)} | Rata-rata:{' '}
                            {formatScore(item.average)} | Tertinggi: {formatScore(item.highest)}
                          </title>
                          <rect
                            x={groupStartX - 6}
                            y={scoreChartPad.top}
                            width={scoreGroupWidth + 12}
                            height={scorePlotHeight + 28}
                            rx="6"
                            fill="#297bbf"
                            fillOpacity="0"
                            className="group-hover:fill-opacity-10 group-focus:fill-opacity-10 transition-all"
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
                                  rx="2.5"
                                  fill={bar.color}
                                  opacity="0.92"
                                  className="group-hover:opacity-100 transition-opacity"
                                />
                                <text
                                  x={x + scoreBarWidth / 2}
                                  y={Math.max(scoreChartPad.top + 9, y - 3)}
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
                                y={scoreChartHeight - 16}
                                textAnchor="middle"
                                fontSize="9"
                                fill="#475569"
                                className="group-hover:fill-brand font-medium transition-colors"
                              >
                                {shortenLabel(item.rawSubject || item.subject, 10)}
                              </text>
                              <text
                                x={centerX}
                                y={scoreChartHeight - 4}
                                textAnchor="middle"
                                fontSize="10"
                                fill="#297bbf"
                                fontWeight="700"
                              >
                                {item.kelas}
                              </text>
                            </>
                          ) : (
                            <text
                              x={centerX}
                              y={scoreChartHeight - 7}
                              textAnchor="middle"
                              fontSize="10"
                              fill="#475569"
                              className="group-hover:fill-brand group-hover:font-semibold transition-colors"
                            >
                              {shortenLabel(item.subject, 12)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between gap-2">
                  <span className="truncate">
                    Skala nilai 0–100 dari hasil ujian yang telah diselesaikan peserta didik.
                  </span>
                  <button
                    type="button"
                    className="text-brand font-semibold cursor-pointer hover:underline whitespace-nowrap"
                    onClick={() => setSelectedMapelKey(displayedScoreStats[0].subject)}
                  >
                    Perbesar rincian &rarr;
                  </button>
                </div>
              </>
            ) : (
              /* Formal Tabular Score View */
              <>
                <div className="flex-1 overflow-auto max-h-[250px] border border-slate-200/80 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold">Mata Pelajaran</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Peserta</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Terendah</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Rata-rata</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Tertinggi</th>
                        <th className="py-2 px-3 font-semibold text-right hidden sm:table-cell">Rentang</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayedScoreStats.map((item) => {
                        const range = Math.max(0, item.highest - item.lowest);
                        return (
                          <tr
                            key={`row-${item.subject}`}
                            onClick={() => setSelectedMapelKey(item.subject)}
                            className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                          >
                            <td className="py-2 px-3 font-medium text-slate-800">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{item.rawSubject || item.subject}</span>
                                {item.kelas && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-brand border border-blue-200/70">
                                    {item.kelas}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-2.5 text-right text-slate-600 tabular-nums">
                              {item.count ? item.count.toLocaleString('id-ID') : '—'}
                            </td>
                            <td className="py-2 px-2.5 text-right font-semibold text-rose-600 tabular-nums">
                              {formatScore(item.lowest)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-bold text-brand tabular-nums">
                              {formatScore(item.average)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-semibold text-emerald-700 tabular-nums">
                              {formatScore(item.highest)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-500 tabular-nums hidden sm:table-cell">
                              {range.toFixed(1)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between gap-2">
                  <span>Klik baris mata pelajaran untuk membuka rincian statistik.</span>
                  <span className="tabular-nums font-medium text-slate-600">
                    {displayedScoreStats.length} entri
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Bottom Compact Section: Agenda & Status Ujian Terkini (0 Extra DB Queries) */}
      <section className="bg-white rounded-xl border border-slate-200/90 shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <i className="fas fa-calendar-alt text-brand text-xs flex-shrink-0" />
            <h2 className="font-bold text-slate-800 text-xs sm:text-sm font-heading truncate">
              Agenda &amp; Status Ujian Terkini
            </h2>
            {!loading && stats.totalExams > 0 && (
              <div className="hidden md:flex items-center gap-1.5 text-[11px] ml-1">
                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200/80 font-medium tabular-nums">
                  {stats.activeExams} Aktif
                </span>
                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 font-medium tabular-nums">
                  {stats.scheduledExams} Terjadwal
                </span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200/80 font-medium tabular-nums">
                  {stats.completedExams} Selesai
                </span>
              </div>
            )}
          </div>
          <Link
            href={agendaAllHref}
            prefetch={false}
            className="text-xs font-semibold text-brand hover:text-brand-dark hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>{agendaAllLabel}</span>
            <i className="fas fa-arrow-right text-[10px]" />
          </Link>
        </div>

        {loading ? (
          <div className="p-3.5 space-y-2 animate-pulse">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={`agenda-skel-${i}`} className="h-9 rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : prioritizedExams.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-slate-500">
            Belum ada jadwal ujian pada periode ujian aktif saat ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50/90 text-slate-500 border-b border-slate-200/80">
                <tr>
                  <th className="py-2 px-4 font-semibold">Mata Pelajaran</th>
                  <th className="py-2 px-3 font-semibold">Kelas</th>
                  <th className="py-2 px-3 font-semibold">Waktu Pelaksanaan (WIB)</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 px-4 font-semibold text-right">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {prioritizedExams.map(({ exam, phase }) => {
                  const formattedExamKelas = formatClassCsvDisplay(exam.kelas, ', ');
                  const kelasList = parseClassList(formattedExamKelas);
                  const kelasDisplay =
                    kelasList.length <= 3
                      ? kelasList.join(', ') || '—'
                      : `${kelasList.slice(0, 3).join(', ')} +${kelasList.length - 3}`;

                  const actionLink =
                    phase === 'active'
                      ? isAdmin || isKepalaSekolah
                        ? { href: '/dashboard/monitor', label: 'Monitor' }
                        : { href: '/dashboard/results', label: 'Rekap' }
                      : phase === 'completed'
                        ? { href: '/dashboard/results', label: 'Rekap Nilai' }
                        : isAdmin
                          ? { href: '/dashboard/exams', label: 'Kelola' }
                          : { href: '/dashboard/bank-soal', label: 'Bank Soal' };

                  return (
                    <tr key={exam.exam_id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                        {exam.subject || exam.exam_id}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-[200px] truncate" title={formattedExamKelas}>
                        {kelasDisplay}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap tabular-nums">
                        {formatExamScheduleRange(exam.start_date, exam.end_date)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {phase === 'active' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            Berlangsung
                          </span>
                        ) : phase === 'scheduled' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                            <i className="fas fa-clock text-[9px]" />
                            Terjadwal
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                            <i className="fas fa-check text-[9px]" />
                            Selesai
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <Link
                          href={actionLink.href}
                          prefetch={false}
                          className="text-[11px] font-semibold text-brand hover:text-brand-dark hover:underline"
                        >
                          {actionLink.label} &rarr;
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal Rincian Capaian Nilai per Mapel */}
      {selectedMapelGraph && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-score-title"
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 fade-in"
          onClick={() => setSelectedMapelKey(null)}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-brand text-white flex items-center justify-center shadow-sm flex-shrink-0">
                  <i className="fas fa-chart-column text-sm" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3
                      id="modal-score-title"
                      className="text-sm sm:text-base font-bold text-slate-900 font-heading truncate"
                    >
                      {selectedMapelGraph.rawSubject || selectedMapelGraph.subject}
                    </h3>
                    {selectedMapelGraph.kelas && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-brand border border-blue-200">
                        Kelas {formatClassTokenDisplay(selectedMapelGraph.kelas)}
                      </span>
                    )}
                    {Boolean(selectedMapelGraph.count) && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">
                        {selectedMapelGraph.count} Peserta Selesai
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Rincian capaian statistik nilai peserta didik (Skala 0–100)
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup rincian statistik"
                onClick={() => setSelectedMapelKey(null)}
                className="w-8 h-8 rounded-lg hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer flex-shrink-0"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 space-y-4 overflow-y-auto max-h-[78vh]">
              {/* 3 Metric Cards */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-rose-200/80 bg-rose-50/60 p-3 text-center">
                  <div className="text-[11px] font-semibold text-rose-700">Nilai Terendah</div>
                  <div className="text-2xl font-bold text-rose-800 font-heading mt-1 tabular-nums">
                    {formatScore(selectedMapelGraph.lowest)}
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200/80 bg-blue-50/60 p-3 text-center">
                  <div className="text-[11px] font-semibold text-brand">Nilai Rata-rata</div>
                  <div className="text-2xl font-bold text-brand-dark font-heading mt-1 tabular-nums">
                    {formatScore(selectedMapelGraph.average)}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-center">
                  <div className="text-[11px] font-semibold text-emerald-700">Nilai Tertinggi</div>
                  <div className="text-2xl font-bold text-emerald-800 font-heading mt-1 tabular-nums">
                    {formatScore(selectedMapelGraph.highest)}
                  </div>
                </div>
              </div>

              {/* Perbandingan Visual */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-3">
                  <span>Perbandingan Distribusi Nilai</span>
                  <span className="text-slate-500 font-normal tabular-nums">
                    Rentang:{' '}
                    <strong className="text-slate-800">
                      {Math.max(0, selectedMapelGraph.highest - selectedMapelGraph.lowest).toFixed(1)} poin
                    </strong>
                  </span>
                </div>
                <div className="space-y-3">
                  {[
                    {
                      label: 'Nilai Terendah',
                      value: selectedMapelGraph.lowest,
                      dotClass: 'bg-rose-500',
                      barClass: 'bg-rose-500',
                      textClass: 'text-rose-700',
                    },
                    {
                      label: 'Nilai Rata-rata',
                      value: selectedMapelGraph.average,
                      dotClass: 'bg-brand',
                      barClass: 'bg-brand',
                      textClass: 'text-brand-dark',
                    },
                    {
                      label: 'Nilai Tertinggi',
                      value: selectedMapelGraph.highest,
                      dotClass: 'bg-emerald-600',
                      barClass: 'bg-emerald-600',
                      textClass: 'text-emerald-800',
                    },
                  ].map((metric) => {
                    const clamped = clampScore(metric.value);
                    const widthPct = clamped === 0 ? 0 : Math.max(2, clamped);
                    return (
                      <div key={metric.label} className="space-y-1">
                        <div className="flex justify-between text-xs font-semibold">
                          <span className={`${metric.textClass} flex items-center gap-1.5`}>
                            <span className={`w-2.5 h-2.5 rounded-sm ${metric.dotClass} inline-block`} />
                            {metric.label}
                          </span>
                          <span className={`${metric.textClass} font-bold tabular-nums`}>
                            {formatScore(metric.value)} / 100
                          </span>
                        </div>
                        <div className="relative h-3.5 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${metric.barClass} transition-all duration-300`}
                            style={{ width: `${widthPct}%` }}
                          />
                          <div
                            className="absolute top-0 bottom-0 w-px bg-amber-600/70"
                            style={{ left: `${KKM_THRESHOLD}%` }}
                            title={`Acuan KKM ${KKM_THRESHOLD}`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2.5 text-[11px] text-slate-400">
                  Garis vertikal kuning menunjukkan acuan nilai {KKM_THRESHOLD}.
                </p>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs flex-shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedMapelIndex > 0) {
                      setSelectedMapelKey(displayedScoreStats[selectedMapelIndex - 1].subject);
                    }
                  }}
                  disabled={selectedMapelIndex <= 0}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <i className="fas fa-chevron-left mr-1" /> Sebelumnya
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedMapelIndex >= 0 && selectedMapelIndex < displayedScoreStats.length - 1) {
                      setSelectedMapelKey(displayedScoreStats[selectedMapelIndex + 1].subject);
                    }
                  }}
                  disabled={selectedMapelIndex < 0 || selectedMapelIndex >= displayedScoreStats.length - 1}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Berikutnya <i className="fas fa-chevron-right ml-1" />
                </button>
                {selectedMapelIndex >= 0 && (
                  <span className="hidden sm:inline text-[11px] text-slate-500 ml-1 tabular-nums">
                    {selectedMapelIndex + 1} / {displayedScoreStats.length}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedMapelKey(null)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-900 transition-colors cursor-pointer"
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
