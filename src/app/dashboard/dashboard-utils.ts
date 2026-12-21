import { parseGuruScopes } from '@/lib/guru-scope';

export interface ExamSummary {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
}

export interface Stats {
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

export interface SubjectExecutionSummary {
  executedSubjects: string[];
  pendingSubjects: string[];
}

export interface SubjectScoreStat {
  subject: string;
  rawSubject?: string;
  kelas?: string;
  lowest: number;
  highest: number;
  average: number;
  count?: number;
}

export interface KpiCardItem {
  label: string;
  value: number;
  subLabel: string;
  icon: string;
  accentClass: string;
  href?: string;
  actionHint?: string;
}

export const DONUT_RADIUS = 52;
export const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
export const MAX_BADGE_PREVIEW = 12;
export const POLL_INTERVAL_MS = 180_000;
export const KKM_THRESHOLD = 75;

export function normalizeSubjectName(raw: unknown): string {
  return String(raw || '').trim();
}

export function normalizeStringList(raw: unknown): string[] {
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

export function parseClassList(raw: unknown): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

export function parseDateSafe(raw: unknown): Date | null {
  const date = new Date(String(raw || ''));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function clampScore(raw: unknown): number {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, numeric));
}

export function formatScore(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function shortenLabel(label: string, maxLength = 12): string {
  const text = String(label || '').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}...`;
}

export function formatWibDateLong(timestampMs: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(timestampMs));
}

export function formatWibTimeShort(timestampMs: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestampMs));
}

export function formatExamScheduleRange(startRaw: string, endRaw: string): string {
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

export function getExamPhase(exam: ExamSummary, nowMs: number): 'active' | 'scheduled' | 'completed' {
  const st = String(exam.status || '').trim().toLowerCase();
  const start = parseDateSafe(exam.start_date);
  const end = parseDateSafe(exam.end_date);

  if (st === 'aktif') return 'active';
  if (st === 'completed') return 'completed';
  if (start && start.getTime() > nowMs) return 'scheduled';
  if (end && end.getTime() < nowMs) return 'completed';
  return 'scheduled';
}

export function extractGuruAssignedSubjects(raw: unknown): string[] {
  const byKey = new Map<string, string>();
  for (const scope of parseGuruScopes(raw)) {
    const label = normalizeSubjectName(scope.subject);
    if (!label) continue;
    const key = label.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, label);
  }
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
}

export function buildSubjectExecutionSummary(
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
